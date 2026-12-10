import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Building,
  Sparkles,
  Layers,
  Cpu,
  Mail,
  Receipt,
  Server,
  ExternalLink,
  LogOut,
  ShieldCheck,
  Menu,
  Plus,
  X,
  ChevronRight
} from 'lucide-react';

import Documents from './Documents';
import ComplianceCertificates from './ComplianceCertificates';
import ErpAgreements from './ErpAgreements';
import ErpCrm from './ErpCrm';
import ErpSamples from './ErpSamples';
import ErpProcessPlans from './ErpProcessPlans';
import ErpInstruments from './ErpInstruments';
import ErpNonconformance from './ErpNonconformance';
import ErpTraceability from './ErpTraceability';
import AdminDashboard from './AdminDashboard';
import CompanySettings from './CompanySettings';
import CompanyMaster from './CompanyMaster';
import ContentEditor from './ContentEditor';
import ProductsManager from './ProductsManager';
import MachineryManager from './MachineryManager';
import InquiriesManager from './InquiriesManager';
import BillingManager from './BillingManager';
import CustomerMaster from './CustomerMaster';
import GstConfiguration from './GstConfiguration';
import ErpAccess from './ErpAccess';
import { ComponentMaster, WorkOrders } from './ErpOrders';
import ErpMaterials from './ErpMaterials';
import ErpProduction from './ErpProduction';
import ErpDispatch from './ErpDispatch';
import ErpBilling from './ErpBilling';
import ErpPayments from './ErpPayments';
import ErpReconciliation from './ErpReconciliation';
import ErpReturns from './ErpReturns';
import ErpQuality from './ErpQuality';
import ErpSearch from './ErpSearch';
import ErpAutomation from './ErpAutomation';
import ErpReports from './ErpReports';
import {
  DomainAdmin,
  Branding,
  PageEditor,
  PortalAccounts
} from './WebsiteAdmin';

const menuGroups = [
  ['Sales and CRM', ['customer-pipeline', 'inquiries', 'sample-development', 'work-orders', 'customer-agreements']],
  ['Master Data', ['company-master', 'customers', 'vendors', 'components', 'machinery']],
  ['Customer Material Management', ['customer-materials', 'material-returns']],
  ['Production Management', ['process-plans', 'production']],
  ['Quality Control', ['quality', 'nonconformance', 'instruments']],
  ['Dispatch Management', ['dispatch']],
  ['Billing and Finance', ['billing', 'job-work-billing', 'erp-payments', 'gst-configuration']],
  ['Reports and Analytics', ['reconciliation', 'erp-reports', 'traceability']],
  ['Company Documents', ['documents', 'compliance-certificates']],
  [
    'Website Management',
    ['company', 'content', 'products', 'branding', 'pages']
  ],
  ['Portal Management', ['accounts']],
  ['Administration', ['erp-access', 'automation', 'domains']]
];

export default function AdminLayout({
  content,
  adminUser,
  company,
  hero,
  about,
  onExitAdmin,
  onLogout,
  onContentRefresh
}) {
  const [activeTab, setActiveTab] = useState('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [customerViewRequest, setCustomerViewRequest] = useState(null);
  const [createRequested, setCreateRequested] = useState(null);
  const quickCreateRef = useRef(null);
  const [billingDraft, setBillingDraft] = useState(null);
  const [traceSearch,setTraceSearch] = useState('');

  useEffect(() => {
    if (!sidebarOpen) return;
    const dismiss = (event) => {
      if (event.key === 'Escape') setSidebarOpen(false);
    };
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [sidebarOpen]);

  const menuItems = [
    { id: 'dashboard', label: 'Command Center', icon: LayoutDashboard },
    { id: 'company', label: 'Company & Logo CMS', icon: Building },
    { id: 'content', label: 'Hero & Content CMS', icon: Sparkles },
    { id: 'products', label: 'Products & Services', icon: Layers },
    { id: 'machinery', label: 'Machine Shop Fleet', icon: Cpu },
    { id: 'inquiries', label: 'RFQ Inquiries CRM', icon: Mail },
    { id: 'customer-pipeline', label: 'Customer pipeline', icon: Mail },
    { id: 'sample-development', label: 'Sample development', icon: Layers },
    { id: 'company-master', label: 'Company Master', icon: Building },
    { id: 'customers', label: 'Customer Master', icon: Building },
    { id: 'vendors', label: 'Vendor Master', icon: Building },
    { id: 'components', label: 'Components & drawings', icon: Layers },
    { id: 'work-orders', label: 'Customer work orders', icon: Layers },
    { id: 'customer-agreements', label: 'Customer agreements', icon: Receipt },
    { id: 'customer-materials', label: 'Customer materials', icon: Layers },
    { id: 'material-returns', label: 'Scrap & material returns', icon: Layers },
    { id: 'production', label: 'Production & final quality', icon: Cpu },
    { id: 'process-plans', label: 'Manufacturing process plans', icon: Layers },
    { id: 'quality', label: 'Quality inspections', icon: ShieldCheck },
    { id: 'nonconformance', label: 'Rejection and rework', icon: ShieldCheck },
    { id: 'instruments', label: 'Instrument calibration', icon: ShieldCheck },
    { id: 'dispatch', label: 'Delivery Challans & dispatch', icon: Layers },
    { id: 'job-work-billing', label: 'Job work billing', icon: Receipt },
    { id: 'erp-payments', label: 'Payments & receivables', icon: Receipt },
    { id: 'gst-configuration', label: 'GST Configuration', icon: Receipt },
    { id: 'reconciliation', label: 'Material reconciliation', icon: Layers },
    { id: 'erp-reports', label: 'ERP reports', icon: LayoutDashboard },
    { id: 'traceability', label: 'Manufacturing traceability', icon: Layers },
    { id: 'billing', label: 'Billing & Invoicing', icon: Receipt },
    { id: 'branding', label: 'Branding & SEO', icon: Building },
    { id: 'pages', label: 'Pages & publishing', icon: Layers },
    { id: 'documents', label: 'Company documents', icon: Receipt },
    { id: 'compliance-certificates', label: 'ISO compliance certificates', icon: ShieldCheck },
    { id: 'accounts', label: 'Portal access', icon: ShieldCheck },
    { id: 'erp-access', label: 'ERP branch access', icon: ShieldCheck },
    { id: 'automation', label: 'ERP reminders & drafts', icon: Receipt },
    ...(adminUser.role === 'superadmin'
      ? [{ id: 'domains', label: 'Domain management', icon: Server }]
      : [])
  ];

  const companyName = company.display_name || company.company_name;
  const dark = company.admin_theme === 'dark';
  const logo = (dark && company.dark_logo) || company.logo_url;
  const activeItem = menuItems.find((item) => item.id === activeTab);
  const activeGroup = menuGroups.find(([, ids]) =>
    ids.includes(activeTab)
  )?.[0];

  function navigate(tab, search = '') {
    if (tab==='traceability') setTraceSearch(search);
    if (quickCreateRef.current) quickCreateRef.current.open = false;
    setCreateRequested(null);
    setCustomerViewRequest(['customers', 'vendors'].includes(tab) ? 'list' : null);
    setActiveTab(tab);
    setSidebarOpen(false);
    setBillingDraft(null);
  }

  function quickCreate(tab) {
    navigate(tab);
    if (tab === 'customers' || tab === 'vendors') setCustomerViewRequest('add');
    else setCreateRequested(tab);
  }

  function menuButton(item) {
    const Icon = item.icon;
    const button = (
      <button
        key={item.id}
        type="button"
        className="office-nav-item"
        aria-current={activeTab === item.id ? 'page' : undefined}
        onClick={() => navigate(item.id)}
      >
        <Icon size={16} aria-hidden="true" />
        <span>{item.label}</span>
      </button>
    );
    if (!['customers', 'vendors'].includes(item.id)) return button;
    const label = item.id === 'customers' ? 'Add customer' : 'Add vendor';

    return (
      <div key={item.id} className="flex items-center gap-1">
        {button}
        <button
          type="button"
          className="office-icon-button shrink-0"
          aria-label={label + ' from menu'}
          title={label}
          onClick={() => quickCreate(item.id)}
        >
          <Plus size={16} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <div className="admin-workspace" data-palette={dark ? 'dark' : 'light'}>
      <a className="office-skip-link no-print" href="#office-main">Skip to workspace</a>
      {sidebarOpen && (
        <button
          type="button"
          className="office-backdrop no-print"
          aria-label="Close navigation"
          onClick={() => setSidebarOpen(false)}
        />
      )}
      <aside
        id="office-navigation"
        aria-label="Admin navigation"
        className={
          sidebarOpen
            ? 'office-sidebar office-sidebar-open no-print'
            : 'office-sidebar no-print'
        }
      >
        <button
          type="button"
          className="office-company"
          onClick={() => navigate('dashboard')}
          aria-label="Open Command Center"
        >
          <span className="office-company-mark">
            {logo ? (
              <img
                src={logo}
                alt=""
                onError={(event) => {
                  event.currentTarget.hidden = true;
                }}
              />
            ) : (
              <Building size={19} aria-hidden="true" />
            )}
          </span>
          <span className="office-company-name">
            {companyName || 'Sri Sakthi Industries'}
          </span>
        </button>
        <nav className="office-nav">
          {menuButton(menuItems[0])}
          {menuGroups.map(([label, ids]) => {
            const items = menuItems.filter((item) => ids.includes(item.id));
            const Icon = items[0].icon;
            return (
              <details key={label} open={ids.includes(activeTab) || undefined}>
                <summary>
                  <Icon size={16} aria-hidden="true" />
                  <span>{label}</span>
                  <ChevronRight
                    className="office-chevron"
                    size={14}
                    aria-hidden="true"
                  />
                </summary>
                <div className="office-nav-children">
                  {items.map(menuButton)}
                </div>
              </details>
            );
          })}
        </nav>
      </aside>

      <div className="office-app">
        <header className="office-topbar no-print">
          <button
            type="button"
            className="office-icon-button office-mobile-menu"
            aria-label={sidebarOpen ? 'Close navigation' : 'Open navigation'}
            aria-expanded={sidebarOpen}
            aria-controls="office-navigation"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            {sidebarOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
          <div className="office-breadcrumb" aria-label="Current section">
            {activeGroup && (
              <>
                <span>{activeGroup}</span>
                <ChevronRight size={14} aria-hidden="true" />
              </>
            )}
            <strong>{activeItem?.label}</strong>
          </div>
          <ErpSearch onNavigate={navigate} />
          <div className="office-header-actions">
            <details className="office-quick-create" ref={quickCreateRef}
              onBlur={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Escape') return;
                event.currentTarget.open = false;
                event.currentTarget.querySelector('summary')?.focus();
              }}>
              <summary className="office-button office-primary" aria-label="Create record">
                <Plus size={17} aria-hidden="true" /><span>New</span>
              </summary>
              <ul>
                {[['customers', 'Customer'], ['vendors', 'Vendor'], ['work-orders', 'Work order'], ['billing', 'Tax invoice']].map(([tab, label]) => (
                  <li key={tab}><button type="button" onClick={() => quickCreate(tab)}>{label}</button></li>
                ))}
              </ul>
            </details>
            <button
              type="button"
              className="office-icon-button"
              aria-label="View Live Website"
              title="View Live Website"
              onClick={onExitAdmin}
            >
              <ExternalLink size={17} />
            </button>
            <span
              className="office-user"
              aria-label={adminUser.username}
              title={adminUser.username}
            >
              {(adminUser.username || 'A').slice(0, 1).toUpperCase()}
            </span>
            <button
              type="button"
              className="office-icon-button"
              aria-label="Logout"
              title="Log out"
              onClick={onLogout}
            >
              <LogOut size={17} />
            </button>
          </div>
        </header>
        <main id="office-main" tabIndex={-1} className="office-content">
          <div className="office-content-inner">
            {activeTab === 'dashboard' && (
              <AdminDashboard onNavigate={navigate} company={company} />
            )}
            {activeTab === 'company' && (
              <CompanySettings
                initialCompany={company}
                onUpdate={onContentRefresh}
              />
            )}
            {activeTab === 'content' && (
              <ContentEditor
                initialHero={hero}
                initialAbout={about}
                onHeroUpdate={onContentRefresh}
                onAboutUpdate={onContentRefresh}
              />
            )}
            {activeTab === 'products' && (
              <ProductsManager onRefreshContent={onContentRefresh} />
            )}
            {activeTab === 'machinery' && (
              <MachineryManager onRefreshContent={onContentRefresh} />
            )}
            {activeTab === 'inquiries' && <InquiriesManager />}
            {['customers', 'vendors'].includes(activeTab) && (
              <CustomerMaster
                key={activeTab}
                vendor={activeTab === 'vendors'}
                viewRequest={customerViewRequest}
                setViewRequest={setCustomerViewRequest}
              />
            )}
            {activeTab === 'gst-configuration' && <GstConfiguration />}
            {activeTab === 'company-master' && <CompanyMaster canApprove={adminUser.role === 'superadmin'} onBrandRefresh={onContentRefresh} />}
            {activeTab === 'components' && <ComponentMaster />}
            {activeTab === 'work-orders' && <WorkOrders createRequested={createRequested === 'work-orders'} onCreateHandled={setCreateRequested} />}
            {activeTab === 'customer-pipeline' && <ErpCrm />}
            {activeTab === 'sample-development' && <ErpSamples />}
            {activeTab === 'customer-agreements' && <ErpAgreements />}
            {activeTab === 'traceability' && <ErpTraceability initialSearch={traceSearch} />}
            {activeTab === 'customer-materials' && <ErpMaterials />}
            {activeTab === 'material-returns' && <ErpReturns />}
            {activeTab === 'production' && <ErpProduction />}
            {activeTab === 'process-plans' && <ErpProcessPlans />}
            {activeTab === 'quality' && <ErpQuality />}
            {activeTab === 'nonconformance' && <ErpNonconformance />}
            {activeTab === 'instruments' && <ErpInstruments />}
            {activeTab === 'dispatch' && <ErpDispatch />}
            {activeTab === 'job-work-billing' && (
              <ErpBilling draft={billingDraft} />
            )}
            {activeTab === 'erp-payments' && <ErpPayments />}
            {activeTab === 'reconciliation' && <ErpReconciliation />}
            {activeTab === 'erp-reports' && <ErpReports />}
            {activeTab === 'billing' && <BillingManager company={company} createRequested={createRequested === 'billing'} onCreateHandled={setCreateRequested} />}
            {activeTab === 'domains' && <DomainAdmin />}
            {activeTab === 'branding' && (
              <Branding content={content} refresh={onContentRefresh} />
            )}
            {activeTab === 'pages' && (
              <PageEditor content={content} refresh={onContentRefresh} />
            )}
            {activeTab === 'documents' && <Documents />}
            {activeTab === 'compliance-certificates' && <ComplianceCertificates />}
            {activeTab === 'accounts' && <PortalAccounts />}
            {activeTab === 'erp-access' && <ErpAccess />}
            {activeTab === 'automation' && (
              <ErpAutomation
                onBilling={(draft) => {
                  setBillingDraft(draft);
                  setActiveTab('job-work-billing');
                }}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
