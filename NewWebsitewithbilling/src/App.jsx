import React, { useState, useEffect } from 'react';
import { WebsiteCopy } from './components/WebsiteCopy';
import SitePage from './components/SitePage';
import Portal from './admin/Portal';
import { request } from './services/platform';
import Navbar from './components/Navbar';
import Hero from './components/Hero';
import About from './components/About';
import Services from './components/Services';
import Machinery from './components/Machinery';
import Industries from './components/Industries';
import Contact from './components/Contact';
import Footer from './components/Footer';
import QuoteModal from './components/QuoteModal';
import CompanyHomepage from './components/CompanyHomepage';

import AdminLogin from './admin/AdminLogin';
import AdminLayout from './admin/AdminLayout';
import CompanyMaster from './admin/CompanyMaster';
import PortalInvitation from './admin/PortalInvitation';
import { api } from './services/api';

const accountPaths = ['/admin', '/login', '/customer', '/vendor', '/employee', '/auditor'];

export default function App({ primaryPublicSite, temporaryBrand }) {
  const [content, setContent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Modals & View Modes
  const [isQuoteOpen, setIsQuoteOpen] = useState(false);
  const [isAdminView, setIsAdminView] = useState(false);
  const [privateCompany, setPrivateCompany] = useState({});
  const [adminUser, setAdminUser] = useState(null);

  useEffect(() => {
    loadContent();
    const path = location.pathname.replace(/\/$/, '');
    if (accountPaths.includes(path)) {
      request('auth/me')
        .then(({ user }) => handleLoginSuccess(user))
        .catch(() => {}); // The account route already shows the sign-in form.
    }
  }, []);

  const loadContent = async () => {
    try {
      const data = await api.getContent();
      data.company = { ...data.company, ...data.config.branding };
      document.title =
        data.pages.find((p) => p.slug === location.pathname)?.title ||
        data.config.settings?.seo_title ||
        data.company.display_name ||
        data.company.company_name ||
        'Website';
      const root = document.documentElement;
      for (const key of ['primary', 'secondary', 'accent']) {
        const hex = data.company[key + '_color'];
        if (hex && /^#[a-f0-9]{6}$/i.test(hex))
          root.style.setProperty(
            '--' + key,
            hex
              .slice(1)
              .match(/../g)
              .map((x) => parseInt(x, 16))
              .join(' ')
          );
        else root.style.removeProperty('--' + key);
      }
      root.dataset.theme = location.pathname.replace(/\/$/, '') === '/admin'
        ? data.company.admin_theme === 'dark' ? 'dark' : 'light'
        : data.config.theme?.website_theme || 'dark';
      if (root.dataset.theme === 'dark' && data.company.dark_logo)
        data.company.logo_url = data.company.dark_logo;
      if (temporaryBrand) {
        data.company.logo_url = temporaryBrand.logo;
        data.company.favicon_url = temporaryBrand.favicon;
      }
      root.style.setProperty(
        '--font',
        data.company.typography || 'Plus Jakarta Sans'
      );
      if (data.company.favicon_url) {
        const icon =
          document.querySelector('link[rel=icon]') ||
          document.createElement('link');
        icon.rel = 'icon';
        icon.href = data.company.favicon_url;
        document.head.append(icon);
      }
      if (!data.company.favicon_url) document.querySelector('link[rel=icon]')?.remove();
      setError(null);
      setContent(data);
    } catch (err) {
      console.error('Failed to load content:', err);
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSuccess = async (user) => {
    const admin = ['admin', 'superadmin'].includes(user.role);
    const destination = admin ? '/admin' : '/' + user.role;
    if (destination === '/login' || !accountPaths.includes(destination))
      return;
    if (location.pathname !== destination) {
      location.replace(destination);
      return;
    }
    if (admin) {
      try {
        const profile = await request('content/company');
        setPrivateCompany(profile);
      } catch (err) {
        setError(err.message);
        return;
      }
    }
    setAdminUser(user);
    setIsAdminView(true);
  };

  const handleLogout = () => {
    localStorage.removeItem('erp_session_token');
    localStorage.removeItem('erp_session_user');
    setAdminUser(null);
    setIsAdminView(false);
    location.replace('/');
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-steel-950 flex flex-col items-center justify-center text-white space-y-4">
        <div className="w-12 h-12 rounded-full border-4 border-brand-orange border-t-transparent animate-spin"></div>
        <div className="text-sm font-mono text-slate-400">Loading website…</div>
      </div>
    );
  }

  if (error || !content)
    return (
      <main role="alert" className="p-8">
        {error || 'Website unavailable'}
      </main>
    );
  const company = {
    ...content.company,
    ...(isAdminView ? privateCompany : {}),
    ...content.config.branding
  };
  const refresh = async () => {
    await loadContent();
    setPrivateCompany(await request('content/company'));
  };
  const path = location.pathname.replace(/\/$/, '');
  if (path === '/portal-invitation') return <PortalInvitation company={company} />;
  const internal = accountPaths.includes(path);
  if (internal && !isAdminView)
    return (
      <AdminLogin
        company={company}
        onLoginSuccess={handleLoginSuccess}
        onCancel={() => location.assign('/')}
        office={location.pathname.replace(/\/$/, '') === '/admin'}
      />
    );
  if (
    isAdminView && adminUser?.role === 'auditor'
  ) return (
    <main className="mx-auto max-w-6xl space-y-4 p-4">
      <header className="flex items-center justify-between">
        <h1>Auditor workspace</h1>
        <button type="button" onClick={handleLogout}>Sign out</button>
      </header>
      <CompanyMaster auditor />
    </main>
  );
  if (
    isAdminView &&
    adminUser &&
    !['admin', 'superadmin'].includes(adminUser.role)
  )
    return (
      <Portal role={adminUser.role} company={company} onLogout={handleLogout} />
    );
  const hero = content?.hero || {};
  const about = content?.about || {};
  const services = content?.services || [];
  const machinery = content?.machinery || [];

  // If Admin View is active, render the dedicated Admin Console
  if (isAdminView && adminUser) {
    return (
      <AdminLayout
        adminUser={adminUser}
        company={company}
        hero={hero}
        about={about}
        onExitAdmin={() => location.assign('/')}
        onLogout={handleLogout}
        onContentRefresh={refresh}
        content={content}
      />
    );
  }

  // Public Landing Page
  return (
    <WebsiteCopy.Provider value={content.config.settings?.reference_copy}>
      <div className="industrial-site min-h-screen flex flex-col font-sans">
        {(!primaryPublicSite && !content.referenceLayout) ||
        content.pages.some((p) => p.slug === location.pathname) ||
        location.pathname !== '/' ? (
          <SitePage
            content={content}
            page={content.pages.find((p) => p.slug === location.pathname)}
            onQuote={() => setIsQuoteOpen(true)}
          />
        ) : primaryPublicSite ? (
          <CompanyHomepage company={company} pages={content.pages}
            navigation={content.config.settings?.navigation}
            temporaryBrand={Boolean(temporaryBrand)}
            onOpenQuote={() => setIsQuoteOpen(true)} />
        ) : (
          <>
            {/* Navigation */}
            <Navbar pages={content.pages} navigation={content.config.settings?.navigation}
              company={company}
              onOpenQuote={() => setIsQuoteOpen(true)}
            />

            <main>
              <Hero hero={hero} onOpenQuote={() => setIsQuoteOpen(true)} />
              <Services services={services} onOpenQuote={() => setIsQuoteOpen(true)} />
              <About about={about} company={company} />
              <Machinery machinery={machinery} />
              <Industries />
              <Contact company={company} onOpenQuote={() => setIsQuoteOpen(true)} />
            </main>

            {/* Footer */}
            <Footer company={company} />
          </>
        )}
        {/* Instant RFQ Quote Modal */}
        <QuoteModal
          isOpen={isQuoteOpen}
          onClose={() => setIsQuoteOpen(false)}
          company={company}
        />

      </div>
    </WebsiteCopy.Provider>
  );
}
