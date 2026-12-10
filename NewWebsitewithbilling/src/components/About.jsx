import React from 'react';
import { Target, Compass, Building2, Users2, ShieldCheck, Microscope, Zap, Layers } from 'lucide-react';

import { useCopy } from './WebsiteCopy';

export default function About({ about, company }) {
  const copy=useCopy("About");
  const pillars = [
    {
      icon: Microscope,
      title: copy.sub_micron_metrology,
      desc: copy.equipped_with_mitutoyo_3d_cnc
    },
    {
      icon: ShieldCheck,
      title: copy['100_heat_number_traceability'],
      desc: copy.rigorous_chain_of_custody_tracking
    },
    {
      icon: Zap,
      title: copy.continuous_24_7_production,
      desc: copy.dual_shift_operation_across_multi
    },
    {
      icon: Layers,
      title: copy.turnkey_manufacturing,
      desc: copy.end_to_end_capabilities_spanning
    }
  ];

  return (
    <section id="about" className="py-24 bg-steel-900/60 border-t border-slate-800/80 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-8">
        {/* Section Header */}
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center space-x-2 text-xs font-mono font-semibold uppercase tracking-wider text-brand-orange bg-brand-orange/10 px-3.5 py-1.5 rounded-full border border-brand-orange/20">
            <span>{about.section_title}</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            {about.headline}
          </h2>
          <div className="w-16 h-1 bg-gradient-to-r from-brand-orange to-amber-500 mx-auto rounded-full"></div>
        </div>

        {/* Narrative & Story */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center mb-16">
          <div className="lg:col-span-7 space-y-6 text-slate-300 leading-relaxed text-base sm:text-lg">
            <p>
              {about.description_para1}
            </p>
            <p className="text-slate-400 text-sm sm:text-base">
              {about.description_para2}
            </p>

            {/* Facility & Strength Badges */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="flex items-center space-x-3.5 p-4 rounded-xl bg-steel-950/80 border border-slate-800">
                <div className="p-2.5 rounded-lg bg-brand-orange/10 text-brand-orange">
                  <Building2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs text-slate-400 uppercase font-mono">{copy.infrastructure}</div>
                  <div className="font-bold text-white text-sm sm:text-base">
                    {about.facility_area}
                  </div>
                </div>
              </div>

              <div className="flex items-center space-x-3.5 p-4 rounded-xl bg-steel-950/80 border border-slate-800">
                <div className="p-2.5 rounded-lg bg-sky-500/10 text-sky-400">
                  <Users2 className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-xs text-slate-400 uppercase font-mono">{copy.workforce}</div>
                  <div className="font-bold text-white text-sm sm:text-base">
                    {about.machinist_strength}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Mission & Vision Cards */}
          <div className="lg:col-span-5 space-y-5">
            <div className="p-6 rounded-2xl bg-gradient-to-br from-steel-950 to-steel-900 border border-slate-800 shadow-xl relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-28 h-28 bg-brand-orange/5 rounded-full blur-2xl group-hover:bg-brand-orange/15 transition-all"></div>
              <div className="flex items-center space-x-3 mb-3">
                <div className="p-2 rounded-lg bg-brand-orange/15 text-brand-orange">
                  <Target className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-white">{copy.our_mission}</h3>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {about.mission}
              </p>
            </div>

            <div className="p-6 rounded-2xl bg-gradient-to-br from-steel-950 to-steel-900 border border-slate-800 shadow-xl relative overflow-hidden group">
              <div className="absolute top-0 right-0 w-28 h-28 bg-sky-500/5 rounded-full blur-2xl group-hover:bg-sky-500/15 transition-all"></div>
              <div className="flex items-center space-x-3 mb-3">
                <div className="p-2 rounded-lg bg-sky-500/15 text-sky-400">
                  <Compass className="w-5 h-5" />
                </div>
                <h3 className="text-lg font-bold text-white">{copy.our_vision}</h3>
              </div>
              <p className="text-sm text-slate-300 leading-relaxed">
                {about.vision}
              </p>
            </div>
          </div>
        </div>

        {/* 4 Pillars Grid */}
        <div id="quality" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6 pt-4">
          {pillars.map((p, idx) => {
            const Icon = p.icon;
            return (
              <div key={idx} className="glass-card p-6 rounded-xl flex flex-col justify-between">
                <div>
                  <div className="w-12 h-12 rounded-xl bg-slate-900 flex items-center justify-center text-brand-orange mb-4 border border-slate-800">
                    <Icon className="w-6 h-6" />
                  </div>
                  <h4 className="text-base font-bold text-white mb-2">{p.title}</h4>
                  <p className="text-xs text-slate-400 leading-relaxed">{p.desc}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

