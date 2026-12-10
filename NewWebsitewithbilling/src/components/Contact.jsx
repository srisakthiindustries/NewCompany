import React from 'react';
import { MapPin, Phone, Mail, Clock, MessageSquare, ExternalLink, ShieldCheck } from 'lucide-react';

import { useCopy } from './WebsiteCopy';

export default function Contact({ company, onOpenQuote }) {
  const copy=useCopy("Contact");
  const cleanPhone = (company.whatsapp || company.phone_primary || '').replace(/[^0-9]/g, '');

  return (
    <section id="contact" className="py-24 bg-steel-900/60 border-t border-slate-800/80 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-8">
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center space-x-2 text-xs font-mono font-semibold uppercase tracking-wider text-brand-orange bg-brand-orange/10 px-3.5 py-1.5 rounded-full border border-brand-orange/20">
            <span>{copy.plant_location_inquiries}</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">{copy.connect_with_our_engineering_works}</h2>
          <p className="text-slate-400 text-sm sm:text-base">
            {company.tagline}
          </p>
          <div className="w-16 h-1 bg-gradient-to-r from-brand-orange to-amber-500 mx-auto rounded-full"></div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          {/* Left Cards: Contact Info & Action Buttons */}
          <div className="lg:col-span-5 space-y-4">
            {/* Address Card */}
            <div className="bg-steel-950 p-6 rounded-2xl border border-slate-800 shadow-xl flex items-start space-x-4">
              <div className="p-3 rounded-xl bg-brand-orange/15 text-brand-orange shrink-0">
                <MapPin className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-base font-bold text-white mb-1">{copy.manufacturing_works_works_office}</h4>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {company.address_line1}<br />
                  {company.address_line2}<br />
                  {company.city}, {company.state} - {company.postal_code}, {company.country}
                </p>
                <div className="mt-2 text-[11px] font-mono text-slate-400">{copy.gstin}<span className="text-white font-medium">{company.gstin}</span>
                </div>
              </div>
            </div>

            {/* Direct Phone & WhatsApp */}
            <div className="bg-steel-950 p-6 rounded-2xl border border-slate-800 shadow-xl flex items-start space-x-4">
              <div className="p-3 rounded-xl bg-emerald-500/15 text-emerald-400 shrink-0">
                <Phone className="w-6 h-6" />
              </div>
              <div className="space-y-1">
                <h4 className="text-base font-bold text-white">{copy.commercial_technical_support}</h4>
                <div className="text-xs text-slate-300 space-y-1">
                  <div>
                    <span className="text-slate-400">{copy.phone}</span>
                    <a href={`tel:${company.phone_primary}`} className="text-white hover:text-brand-orange font-medium">
                      {company.phone_primary}
                    </a>
                  </div>
                  {company.phone_secondary && (
                    <div>
                      <span className="text-slate-400">{copy.alternate}</span>
                      <a href={`tel:${company.phone_secondary}`} className="text-white hover:text-brand-orange font-medium">
                        {company.phone_secondary}
                      </a>
                    </div>
                  )}
                  <div>
                    <span className="text-slate-400">{copy.technical_rfq}</span>
                    <a href={`mailto:${company.email_sales}`} className="text-white hover:text-brand-orange font-medium">
                      {company.email_sales}
                    </a>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap gap-2">
                  <a
                    href={`https://wa.me/${cleanPhone}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>{copy.whatsapp_rfq}</span>
                  </a>

                  <button
                    onClick={onOpenQuote}
                    className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-brand-orange hover:bg-brand-darkOrange text-white text-xs font-bold transition-colors"
                  >
                    <span>{copy.instant_quote}</span>
                  </button>
                </div>
              </div>
            </div>

            {/* Operating Hours */}
            <div className="bg-steel-950 p-6 rounded-2xl border border-slate-800 shadow-xl flex items-start space-x-4">
              <div className="p-3 rounded-xl bg-sky-500/15 text-sky-400 shrink-0">
                <Clock className="w-6 h-6" />
              </div>
              <div>
                <h4 className="text-base font-bold text-white mb-1">{copy.shift_hours_dispatch}</h4>
                <p className="text-xs text-slate-300">
                  {company.working_hours}
                </p>
                <p className="text-[11px] text-slate-400 mt-1">{copy.incoming_raw_material_receiving_8}</p>
              </div>
            </div>
          </div>

          {/* Right Map & Plant Facility View */}
          <div className="lg:col-span-7 bg-steel-950 rounded-2xl border border-slate-800 overflow-hidden shadow-2xl flex flex-col justify-between">
            <div className="p-6 border-b border-slate-800/80 flex items-center justify-between">
              <div>
                <h4 className="text-base font-bold text-white">{copy.plant_geographic_connectivity}</h4>
                <p className="text-xs text-slate-400">
                  {company.factory_address || company.address_line1}
                </p>
              </div>
              <span className="px-2.5 py-1 text-[11px] font-mono text-emerald-400 bg-emerald-500/10 rounded-md border border-emerald-500/20 whitespace-nowrap">
                {company.city}
              </span>
            </div>

            <div className="relative h-72 sm:h-80 w-full bg-slate-900">
              <iframe
                title="Company location"
                src={`https://maps.google.com/maps?output=embed&q=${encodeURIComponent([company.address_line1,company.city,company.country].filter(Boolean).join(", "))}`}
                className="w-full h-full border-0 filter invert-[90%] hue-rotate-180 contrast-125"
                loading="lazy"
              ></iframe>
            </div>

            <div className="p-4 bg-slate-950/90 text-xs text-slate-400 flex flex-col sm:flex-row justify-between items-center gap-2">
              <span className="font-mono">{company.working_hours}</span>
              <a
                href={`https://maps.google.com/?q=${encodeURIComponent([company.address_line1,company.city].filter(Boolean).join(", "))}`}
                target="_blank"
                rel="noreferrer"
                className="text-brand-orange hover:underline inline-flex items-center space-x-1 font-medium"
              >
                <span>{copy.open_in_google_maps}</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

