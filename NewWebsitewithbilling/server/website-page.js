import { configuration, published } from './cms.js';
import { query, siteContext } from './db.js';
import { resolveRequestSite } from './platform.js';
import { ensurePlatform } from './ready.js';

const internalPaths = ['/admin', '/login', '/employee', '/customer', '/vendor', '/auditor', '/portal-invitation'];

export async function websitePage(headers, requestUrl) {
  await ensurePlatform();
  const pathname = requestUrl.split('?')[0];
  const { site, status, destination } = await resolveRequestSite(headers, pathname, requestUrl);
  if (destination) return { redirect: { statusCode: status, destination } };

  const [config, pages, company] = await siteContext.run(site, () =>
    Promise.all([
      configuration(site.websiteId),
      published(site.websiteId),
      query('SELECT company_name,about_short,favicon_url,logo_url FROM company_settings ORDER BY id LIMIT 1')
    ])
  );
  const info = company.rows[0] || {};
  const page = pages.find((entry) => entry.slug === pathname);
  const internal = internalPaths.includes(pathname);
  const primaryPublicSite = site.websiteId === 1 && !internal;
  const temporaryBrand = primaryPublicSite && process.env.TEMPORARY_PUBLIC_BRANDING !== 'false'
    ? {
        logo: '/assets/company/temporary-logo.webp',
        favicon: '/assets/company/temporary-favicon.png',
        faviconFallback: '/assets/company/favicon.ico'
      }
    : null;
  const missing = !page && !internal && pathname !== '/';
  const origin = site.canonical ? 'https://' + site.canonical : '';
  const name = config.branding?.display_name || info.company_name;

  return {
    status: missing ? 404 : 200,
    metadata: {
      title: page?.title || config.settings?.seo_title || name || 'Website',
      description: config.settings?.description || info.about_short || '',
      favicon: temporaryBrand?.favicon || info.favicon_url || '',
      primaryPublicSite,
      temporaryBrand,
      canonical: origin && !internal && !missing ? origin + pathname : '',
      verification: config.settings?.search_console || '',
      noindex: internal || missing,
      structured: JSON.stringify({
        '@context': 'https://schema.org',
        '@type': 'Organization',
        name,
        url: origin || undefined,
        logo: (temporaryBrand?.logo || info.logo_url) && origin
          ? new URL(temporaryBrand?.logo || info.logo_url, origin).href
          : undefined
      }).replace(/</g, '\\u003c')
    }
  };
}
