import { useState } from 'react';
import { Menu, X } from 'lucide-react';
import { useCopy } from './WebsiteCopy';

export default function Navbar({ company, pages = [], navigation, sectionLinks, logoContainsName, onOpenQuote }) {
  const copy = useCopy('Navbar');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const name = company.display_name || company.company_name;
  const defaultSections = [
    { label: copy.home || 'Home', href: '#home' },
    { label: copy.about_us || 'About', href: '#about' },
    { label: copy.capabilities || 'Capabilities', href: '#services' },
    { label: copy.machinery || 'Machinery', href: '#machinery' },
    { label: copy.industries || 'Industries', href: '#industries' },
    { label: copy.quality_lab || 'Quality Lab', href: '#quality' },
    { label: copy.contact || 'Contact', href: '#contact' }
  ];
  const sections = [...(sectionLinks || defaultSections), ...pages.map((page) => ({ label: page.title, href: page.slug }))];
  const configuredLinks = navigation?.trim().split(/\s+/)
    .map((href) => sections.find((section) => section.href === href))
    .filter(Boolean);
  const links = configuredLinks?.length ? configuredLinks : sections;

  return (
    <header className="industrial-header">
      <div className="industrial-container industrial-nav">
        <a href="/" className={logoContainsName ? 'industrial-brand industrial-brand-lockup' : 'industrial-brand'}>
          {company.logo_url && (
            <img src={company.logo_url} alt="" onError={(event) => { event.currentTarget.hidden = true; }} />
          )}
          <span className={logoContainsName && company.logo_url ? 'sr-only' : undefined}>{name}</span>
        </a>
        <button type="button" className="industrial-menu-toggle"
          aria-label={mobileMenuOpen ? 'Close navigation' : 'Open navigation'}
          aria-expanded={mobileMenuOpen} aria-controls="public-navigation"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}>
          {mobileMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
        </button>
        <nav id="public-navigation" aria-label="Main navigation"
          className={mobileMenuOpen ? 'industrial-links is-open' : 'industrial-links'}>
          {links.map(({ href, label }) => (
            <a key={href} href={href} onClick={() => setMobileMenuOpen(false)}>{label}</a>
          ))}
        </nav>
        <button type="button" className="industrial-button industrial-button-primary industrial-nav-quote"
          onClick={() => { setMobileMenuOpen(false); onOpenQuote(); }}>
          {copy.instant_rfq || 'Request a quote'}
        </button>
      </div>
    </header>
  );
}
