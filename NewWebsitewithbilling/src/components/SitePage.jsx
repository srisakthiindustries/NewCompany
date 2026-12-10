import React from 'react';

function PublicForm({ block, index, preview }) {
  const [message, set] = React.useState('');
  async function submit(e) {
    e.preventDefault();
    if (preview) return;
    try {
      const result = await fetch('/api/v1/cms/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: location.pathname,
          index,
          answers: Object.fromEntries(new FormData(e.currentTarget))
        })
      });
      set(
        result.ok
          ? 'Thank you. Your response was received.'
          : 'Unable to submit your response.'
      );
    } catch {
      set('Unable to connect.');
    }
  }
  return (
    <form onSubmit={submit} className="grid gap-3 max-w-xl">
      {block.value
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((name, i) => (
          <label key={i} className="grid">
            {name}
            <input
              className="bg-steel-950 text-white border p-2"
              required
              name={name}
            />
          </label>
        ))}
      <button disabled={preview} className="bg-brand-orange p-2">
        Submit
      </button>
      <p role="status">{message}</p>
    </form>
  );
}
export function Blocks({ blocks, content, onQuote, preview = false }) {
  return blocks.map(({ type, value }, i) => {
    switch (type) {
      case 'form':
        return (
          <PublicForm key={i} index={i} block={{ value }} preview={preview} />
        );
      case 'heading':
        return (
          <h2 key={i} className="text-3xl font-bold">
            {value}
          </h2>
        );
      case 'image':
        return (
          value && (
            <img
              key={i}
              className="max-h-[36rem] object-contain"
              src={value}
              alt=""
            />
          )
        );
      case 'catalogue':
      case 'machinery': {
        const items =
          type === 'catalogue' ? content.services : content.machinery;
        return (
          <section key={i} className="space-y-5">
            {value && <h2 className="text-2xl font-bold">{value}</h2>}
            <div className="grid gap-5 md:grid-cols-3">
              {items.map((item) => (
                <article
                  key={item.id}
                  className="rounded-xl border p-4 space-y-2"
                >
                  {item.image_url && (
                    <img
                      src={item.image_url}
                      alt=""
                      className="w-full h-40 object-cover"
                    />
                  )}
                  <small>{item.category}</small>
                  <h3 className="font-semibold">
                    {item.title || item.machine_name}
                  </h3>
                  <p>{item.summary || item.description || item.make_model}</p>
                </article>
              ))}
            </div>
          </section>
        );
      }
      case 'inquiry':
        return (
          <button
            className="bg-brand-orange rounded px-4 py-2"
            key={i}
            onClick={onQuote}
          >
            {value || 'Contact us'}
          </button>
        );
      default:
        return (
          <p key={i} className="whitespace-pre-line">
            {value}
          </p>
        );
    }
  });
}
export default function SitePage({ page, content, onQuote }) {
  const { company, config, pages } = content;
  const order = (config.settings?.navigation || '')
    .split(/\s+/)
    .filter(Boolean);
  const links = order.length
    ? order.map((path) => pages.find((p) => p.slug === path)).filter(Boolean)
    : pages;
  return (
    <div className="site-page min-h-screen flex flex-col">
      <header className="border-b p-5 flex gap-6 items-center flex-wrap">
        <a className="flex items-center gap-3 text-xl font-semibold" href="/">
          {company.logo_url && (
            <img className="h-10" src={company.logo_url} alt="" />
          )}
          {company.display_name || company.company_name}
        </a>
        <nav className="flex gap-4 flex-wrap">
          {links.map((p) => (
            <a href={p.slug} key={p.slug}>
              {p.title}
            </a>
          ))}
        </nav>
      </header>
      <main className="w-full max-w-6xl mx-auto px-6 py-16 space-y-8 flex-1">
        <h1 className="text-4xl font-bold">
          {page?.title ||
            (location.pathname === '/'
              ? company.tagline || company.company_name
              : 'Page unavailable')}
        </h1>
        <Blocks
          blocks={page?.blocks || []}
          content={content}
          onQuote={onQuote}
        />
      </main>
      <footer className="border-t p-5 flex gap-5 flex-wrap">
        {config.settings?.footer || company.footer_text}
        {['facebook', 'linkedin', 'instagram']
          .filter((k) => company[k])
          .map((k) => (
            <a key={k} href={company[k]}>
              {k}
            </a>
          ))}
      </footer>
    </div>
  );
}
