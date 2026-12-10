import React, { useState } from 'react';
import { X } from 'lucide-react';

import { useCopy } from './WebsiteCopy';

export default function Services({ services = [], onOpenQuote }) {
  const copy=useCopy("Services");
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [activeModalItem, setActiveModalItem] = useState(null);

  const categories = ['All', ...new Set(services.map(s => s.category).filter(Boolean))];

  const filtered = selectedCategory === 'All'
    ? services
    : services.filter(s => s.category === selectedCategory);

  return (
    <section id="services" className="industrial-services py-16 sm:py-20 relative">
      <div className="industrial-container">
        {/* Section Header */}
        <div className="flex flex-col md:flex-row md:items-end justify-between mb-12">
          <div className="space-y-3">
            <p className="industrial-kicker">{copy.manufacturing_capabilities}</p>
            <h2 className="industrial-section-title">{copy.precision_engineering_services_products}</h2>
            <p className="industrial-section-description max-w-2xl">{copy.turnkey_machining_mass_job_work}</p>
          </div>

          <div className="mt-6 md:mt-0">
            <button
              onClick={onOpenQuote}
              className="industrial-button industrial-button-primary whitespace-nowrap"
            >
              <span>{copy.submit_custom_blueprint}</span>
            </button>
          </div>
        </div>

        {/* Category Filter Pills */}
        <div className="industrial-filters">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className="industrial-filter"
              aria-pressed={selectedCategory === cat}
            >
              {cat}
            </button>
          ))}
        </div>

        {/* Services / Products Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {filtered.map((item) => {
            let specs = [];
            try {
              specs = typeof item.specifications === 'string'
                ? JSON.parse(item.specifications)
                : (item.specifications || []);
            } catch (e) {
              specs = [];
            }

            return (
              <div
                key={item.id}
                className="industrial-service-card overflow-hidden flex flex-col justify-between group"
              >
                <div>
                  {/* Image Banner */}
                  <div className="relative h-48 w-full overflow-hidden bg-slate-950">
                    <img
                      src={item.image_url}
                      alt={item.title}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 filter brightness-90"
                      onError={(e) => {
                        e.target.onerror = null;
                        e.target.hidden=true;
                      }}
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-steel-900 via-transparent to-transparent"></div>
                    <span className="industrial-tag absolute top-3 left-3 text-xs font-bold uppercase tracking-wider px-2.5 py-1">
                      {item.category}
                    </span>
                  </div>

                  {/* Card Content */}
                  <div className="p-6 space-y-3">
                    <h3 className="text-xl font-bold">
                      {item.title}
                    </h3>
                    <p className="line-clamp-2 leading-relaxed">
                      {item.summary || item.description}
                    </p>

                    {/* Quick Specs Snippet */}
                    {specs.length > 0 && (
                      <div className="industrial-spec pt-2 border-t space-y-1.5">
                        {specs.slice(0, 3).map((s, idx) => (
                          <div key={idx} className="flex justify-between items-center text-[11px]">
                            <span>{s.label}:</span>
                            <span className="font-semibold truncate max-w-[180px]">{s.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Footer Buttons */}
                <div className="p-6 pt-0 flex items-center justify-between gap-3">
                  <button
                    onClick={() => setActiveModalItem(item)}
                    className="industrial-filter flex-1"
                  >{copy.specifications}</button>
                  <button
                    onClick={onOpenQuote}
                    className="industrial-button industrial-button-primary flex-1 px-2"
                  >
                    <span>{copy.request_quote}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Specifications Modal */}
      {activeModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
          <div className="relative w-full max-w-2xl bg-steel-900 border border-slate-700 rounded-2xl p-6 sm:p-8 shadow-2xl overflow-y-auto max-h-[90vh]">
            <button
              onClick={() => setActiveModalItem(null)}
              aria-label="Close specifications"
              className="absolute top-5 right-5 p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>

            <span className="text-xs font-mono font-bold text-brand-orange uppercase tracking-wider">
              {activeModalItem.category}
            </span>
            <h3 className="text-2xl font-black text-white mt-1 mb-4">
              {activeModalItem.title}
            </h3>

            <p className="text-sm text-slate-300 leading-relaxed mb-6">
              {activeModalItem.description || activeModalItem.summary}
            </p>

            <div className="bg-steel-950 rounded-xl p-4 border border-slate-800 mb-6">
              <h4 className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">{copy.technical_specifications_standards}</h4>
              <div className="space-y-2">
                {(() => {
                  let specs = [];
                  try {
                    specs = typeof activeModalItem.specifications === 'string'
                      ? JSON.parse(activeModalItem.specifications)
                      : (activeModalItem.specifications || []);
                  } catch (e) {
                    specs = [];
                  }
                  if (specs.length === 0) {
                    return <div className="text-xs text-slate-500 italic">{copy.no_specific_specifications_added_contact}</div>;
                  }
                  return specs.map((s, idx) => (
                    <div key={idx} className="flex justify-between py-1 border-b border-slate-800/60 text-xs">
                      <span className="text-slate-400 font-mono">{s.label}</span>
                      <span className="text-white font-medium">{s.value}</span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="flex items-center justify-end space-x-3">
              <button
                onClick={() => setActiveModalItem(null)}
                className="px-4 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg"
              >{copy.close}</button>
              <button
                onClick={() => {
                  setActiveModalItem(null);
                  onOpenQuote();
                }}
                className="px-6 py-2 text-xs font-bold bg-brand-orange hover:bg-brand-darkOrange text-white rounded-lg shadow-lg shadow-brand-orange/20"
              >{copy.get_quote_for_this_part}</button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

