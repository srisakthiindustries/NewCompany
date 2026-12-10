import Head from 'next/head';
import App from '../src/App.jsx';
import { websitePage } from '../server/website-page.js';

export async function getServerSideProps({ req, res, resolvedUrl }) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const result = await websitePage(req.headers, resolvedUrl);
    if (result.redirect) return { redirect: result.redirect };
    res.statusCode = result.status;
    return { props: { metadata: result.metadata } };
  } catch (error) {
    res.statusCode = error.status === 421 ? 421 : 503;
    return {
      props: { error: res.statusCode === 421 ? error.message : 'Website unavailable' }
    };
  }
}

export default function Website({ metadata, error }) {
  if (error) return <main role="alert" className="p-8">{error}</main>;
  const { title, description, favicon, canonical, verification, noindex, structured } = metadata;
  return (
    <>
      <Head>
        <title>{title}</title>
        <meta name="description" content={description} />
        <meta property="og:title" content={title} />
        <meta property="og:description" content={description} />
        {metadata.temporaryBrand && <link rel="shortcut icon" href={metadata.temporaryBrand.faviconFallback} />}
        {favicon && <link rel="icon" href={favicon} />}
        {canonical && <link rel="canonical" href={canonical} />}
        {canonical && <meta property="og:url" content={canonical} />}
        {verification && <meta name="google-site-verification" content={verification} />}
        {noindex && <meta name="robots" content="noindex" />}
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: structured }} />
      </Head>
      <App primaryPublicSite={metadata.primaryPublicSite} temporaryBrand={metadata.temporaryBrand} />
    </>
  );
}
