import React from 'react';
import { ShieldCheck, ArrowUp, Phone, Mail, MapPin } from 'lucide-react';

import { useCopy } from './WebsiteCopy';

export default function Footer({ company }) {
  const copy=useCopy("Footer");
  const scrollToTop = () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer className="bg-steel-950 border-t border-slate-800 text-slate-400 text-xs pt-16 pb-8">
      <div className="max-w-7xl mx-auto px-4 sm:px-8">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-10 mb-12">
          {/* Company Brand Summary */}
          <div className="lg:col-span-5 space-y-4">
            <div className="flex items-center space-x-3">
              {company.logo_url ? (
                <img
                  src={company.logo_url}
                  alt={company.company_name}
                  className="h-10 w-auto object-contain filter drop-shadow rounded"
                  onError={(e) => {
                    e.target.onerror = null;
                    e.target.hidden = true;
                  }}
                />
              ) : (
                <div className="h-10 w-10 rounded bg-gradient-to-tr from-brand-orange to-amber-500 flex items-center justify-center font-black text-white text-lg">
                {company.company_name?.slice(0,1)}
                </div>
              )}
              <span className="text-xl font-black text-white tracking-tight">
                {company.display_name || company.company_name}
              </span>
            </div>

            <p className="text-slate-400 text-xs sm:text-sm leading-relaxed max-w-md">
              {company.about_short}
            </p>

            <div className="flex flex-wrap gap-2 pt-2">
              <span className="px-2.5 py-1 bg-slate-900 rounded border border-slate-800 text-[11px] font-mono text-emerald-400 flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{copy.iso_9001_2015}</span>
              </span>
              <span className="px-2.5 py-1 bg-slate-900 rounded border border-slate-800 text-[11px] font-mono text-sky-400 flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{copy.iatf_16949_compliant}</span>
              </span>
              <span className="px-2.5 py-1 bg-slate-900 rounded border border-slate-800 text-[11px] font-mono text-amber-400 flex items-center space-x-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{copy.ppap_level_3}</span>
              </span>
            </div>
          </div>

          {/* Quick Navigation */}
          <div className="lg:col-span-3 space-y-3">
            <h5 className="font-bold text-white uppercase tracking-wider text-xs font-mono">{copy.engineering_links}</h5>
            <ul className="space-y-2 text-xs">
              <li><a href="#home" className="hover:text-brand-orange transition-colors">{copy.home_capabilities}</a></li>
              <li><a href="#about" className="hover:text-brand-orange transition-colors">{copy.company_profile_quality}</a></li>
              <li><a href="#services" className="hover:text-brand-orange transition-colors">{copy.cnc_vmc_component_catalog}</a></li>
              <li><a href="#machinery" className="hover:text-brand-orange transition-colors">{copy.mazak_doosan_machine_shop}</a></li>
              <li><a href="#industries" className="hover:text-brand-orange transition-colors">{copy.automotive_aerospace_verticals}</a></li>
              <li><a href="#contact" className="hover:text-brand-orange transition-colors">{copy.plant_location_logistics}</a></li>
            </ul>
          </div>

          {/* Works & Compliance */}
          <div className="lg:col-span-4 space-y-3">
            <h5 className="font-bold text-white uppercase tracking-wider text-xs font-mono">{copy.registered_works_contact}</h5>
            <div className="space-y-2 text-xs text-slate-300">
              <div className="flex items-start space-x-2">
                <MapPin className="w-3.5 h-3.5 text-brand-orange mt-0.5 shrink-0" />
                <span>{company.address_line1}, {company.city} - {company.postal_code}</span>
              </div>
              <div className="flex items-center space-x-2">
                <Phone className="w-3.5 h-3.5 text-brand-orange shrink-0" />
                <span>{company.phone_primary} / {company.phone_secondary}</span>
              </div>
              <div className="flex items-center space-x-2">
                <Mail className="w-3.5 h-3.5 text-brand-orange shrink-0" />
                <span>{company.email_sales}</span>
              </div>
              <div className="pt-2 text-[11px] font-mono text-slate-500">{copy.gstin} {company.gstin}
              </div>
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div className="pt-8 border-t border-slate-900 flex flex-col sm:flex-row items-center justify-between text-[11px] text-slate-500 gap-4">
          <div>
            {company.footer_text}
          </div>

          <div className="flex items-center space-x-6">
            <button
              onClick={scrollToTop}
              className="p-2 rounded bg-slate-900 hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
              title="Scroll to top"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}

