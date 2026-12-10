import React, { useState, useEffect } from 'react';
import {
  Mail,
  Layers,
  Cpu,
  Receipt,
  ArrowRight,
  Wallet,
  SlidersHorizontal
} from 'lucide-react';
import { api } from '../services/api';
import ErpDashboard from './ErpDashboard';

const inr = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR'
});

export default function AdminDashboard({ onNavigate, company }) {
  const [metrics, setMetrics] = useState({
    inquiriesCount: 0,
    productsCount: 0,
    machineryCount: 0,
    invoicesCount: 0,
    totalRevenue: 0
  });

  const [recentInvoices, setRecentInvoices] = useState([]);
  const [loadError, setLoadError] = useState(false);
  const [health, setHealth] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function loadStats() {
      try {
        const [inqRes, prodRes, machRes, invRes, healthRes] = await Promise.all(
          [
            api.getInquiries(),
            api.getServices(),
            api.getMachinery(),
            api.getInvoices(),
            api.getHealth()
          ]
        );

        const invoices = (invRes.data || []).filter(
          (invoice) =>
            !invoice.invoice_cancelled_at &&
            invoice.payment_status !== 'Cancelled'
        );
        const totalRev = invoices.reduce(
          (acc, curr) => acc + (Number(curr.grand_total) || 0),
          0
        );

        setMetrics({
          inquiriesCount: (inqRes.data || []).length,
          productsCount: (prodRes.data || []).length,
          machineryCount: (machRes.data || []).length,
          invoicesCount: invoices.length,
          totalRevenue: totalRev
        });

        setRecentInvoices(invoices.slice(0, 5));
        setHealth(healthRes);
      } catch (err) {
        setLoadError(true);
        console.error('Error loading admin dashboard stats:', err);
      } finally {
        setLoading(false);
      }
    }

    loadStats();
  }, []);

  const metricsCards = [
    {
      label: 'Gross tax invoiced',
      value: inr.format(metrics.totalRevenue),
      detail: `${metrics.invoicesCount} issued invoices`,
      icon: Receipt,
      route: 'billing'
    },
    {
      label: 'RFQ inquiries',
      value: metrics.inquiriesCount,
      detail: 'Sales and CRM',
      icon: Mail,
      route: 'inquiries'
    },
    {
      label: 'Catalogue entries',
      value: metrics.productsCount,
      detail: 'Products and services',
      icon: Layers,
      route: 'products'
    },
    {
      label: 'Machinery records',
      value: metrics.machineryCount,
      detail: 'Machine shop fleet',
      icon: Cpu,
      route: 'machinery'
    }
  ];

  return (
    <div className="office-dashboard">
      <div className="office-page-head">
        <div>
          <h1>Command Center</h1>
          <p>{company.display_name || company.company_name}</p>
        </div>
        <div className="office-page-actions">
          <span className="office-health" data-online={health?.status === 'UP'}>
            <span />
            {loading
              ? 'Checking service'
              : health?.status === 'UP'
                ? 'Service online'
                : 'Service unavailable'}
          </span>
          <button
            type="button"
            className="office-button office-primary"
            onClick={() => onNavigate('billing')}
          >
            <Receipt size={17} aria-hidden="true" /> Billing & invoicing
          </button>
        </div>
      </div>
      {loadError && (
        <p role="alert">
          The overview could not load. Open an individual section to check its
          records.
        </p>
      )}
      <div className="office-metrics" aria-busy={loading}>
        {metricsCards.map(({ label, value, detail, icon: Icon, route }) => (
          <button
            type="button"
            className="office-metric"
            key={route}
            onClick={() => onNavigate(route)}
          >
            <span className="office-metric-top">
              {label}
              <span className="office-metric-icon">
                <Icon size={18} aria-hidden="true" />
              </span>
            </span>
            <strong>{loading || loadError ? '—' : value}</strong>
            <span className="office-metric-detail">{detail}</span>
          </button>
        ))}
      </div>

      <div className="office-dashboard-columns">
        <section
          className="office-card office-recent"
          aria-labelledby="office-recent-heading"
        >
          <div className="office-card-heading">
            <h2 id="office-recent-heading">Recent invoices</h2>
            <button
              type="button"
              className="office-text-button"
              onClick={() => onNavigate('billing')}
            >
              View ledger <ArrowRight size={15} aria-hidden="true" />
            </button>
          </div>
          {loading || !recentInvoices.length ? (
            <p className="office-empty">
              {loading
                ? 'Loading invoices…'
                : loadError
                  ? 'Invoice data is unavailable.'
                  : 'No issued invoices yet.'}
            </p>
          ) : (
            <div className="office-table-scroll">
              <table className="office-table">
                <thead>
                  <tr>
                    <th scope="col">Invoice</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Payment status</th>
                    <th scope="col">Total</th>
                  </tr>
                </thead>
                <tbody>
                  {recentInvoices.map((invoice) => (
                    <tr key={invoice.id}>
                      <td>
                        <strong>{invoice.invoice_number}</strong>
                      </td>
                      <td>{invoice.customer_name}</td>
                      <td>
                        <span
                          className="office-status"
                          data-paid={invoice.payment_status === 'Paid'}
                        >
                          {invoice.payment_status || 'Unpaid'}
                        </span>
                      </td>
                      <td>{inr.format(invoice.grand_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section
          className="office-card"
          aria-labelledby="office-shortcuts-heading"
        >
          <div className="office-card-heading">
            <h2 id="office-shortcuts-heading">Quick access</h2>
          </div>
          <div className="office-shortcuts">
            {[
              [
                Receipt,
                'Job work billing',
                'Review unbilled delivery challans',
                'job-work-billing'
              ],
              [
                Wallet,
                'Payments & receivables',
                'Record receipts and check balances',
                'erp-payments'
              ],
              [
                SlidersHorizontal,
                'Company settings',
                'Manage identity and invoice details',
                'company'
              ]
            ].map(([Icon, label, detail, route]) => (
              <button
                type="button"
                key={route}
                onClick={() => onNavigate(route)}
              >
                <span className="office-metric-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <span>
                  <strong>{label}</strong>
                  <small>{detail}</small>
                </span>
                <ArrowRight size={15} aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      </div>
      <ErpDashboard company={company} onNavigate={onNavigate} />
    </div>
  );
}
