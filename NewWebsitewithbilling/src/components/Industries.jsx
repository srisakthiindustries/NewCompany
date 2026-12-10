import React from 'react';
import { Car, Plane, Factory, Activity, Check } from 'lucide-react';

import { useCopy } from './WebsiteCopy';

export default function Industries() {
  const copy=useCopy("Industries");
  const industries = [
    {
      icon: Car,
      name: copy.automotive_tier_1_oems,
      desc: copy.high_volume_production_of_steering,
      items: [copy.powertrain_components, copy.steering_knuckles, copy.suspension_bushings, copy.iatf_16949_audited]
    },
    {
      icon: Plane,
      name: copy.aerospace_defense,
      desc: copy.precision_5_axis_vmc_milling,
      items: [copy.airframe_structural_brackets, copy.radar_waveguide_mounts, copy.missile_shell_spacers, copy.as9100_process_align]
    },
    {
      icon: Factory,
      name: copy.heavy_engineering_hydraulics,
      desc: copy.high_torque_mechanical_components_hydraulic,
      items: [copy.hydraulic_manifolds, copy.industrial_gear_blanks, copy.forged_flange_turning, copy.hardened_wear_sleeves]
    },
    {
      icon: Activity,
      name: copy.medical_instrumentation,
      desc: copy.micro_precision_swiss_type_turned,
      items: [copy.ss316l_sensor_housings, copy.medical_valve_bodies, copy.zero_burr_micro_finishing, copy.ultrasonic_cleaned]
    }
  ];

  return (
    <section id="industries" className="py-24 bg-steel-950 border-t border-slate-800/80 relative">
      <div className="max-w-7xl mx-auto px-4 sm:px-8">
        <div className="text-center max-w-3xl mx-auto mb-16 space-y-4">
          <div className="inline-flex items-center space-x-2 text-xs font-mono font-semibold uppercase tracking-wider text-brand-orange bg-brand-orange/10 px-3.5 py-1.5 rounded-full border border-brand-orange/20">
            <span>{copy.market_verticals}</span>
          </div>
          <h2 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">{copy.industries_served}</h2>
          <p className="text-slate-400 text-sm sm:text-base">{copy.trusted_by_tier_1_manufacturers}</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
          {industries.map((ind, idx) => {
            const Icon = ind.icon;
            return (
              <div
                key={idx}
                className="bg-steel-900/50 border border-slate-800 rounded-2xl p-6 flex flex-col justify-between hover:border-brand-orange/40 transition-all shadow-lg"
              >
                <div>
                  <div className="w-12 h-12 rounded-xl bg-slate-950 flex items-center justify-center text-brand-orange mb-5 border border-slate-800">
                    <Icon className="w-6 h-6" />
                  </div>
                  <h3 className="text-lg font-bold text-white mb-2">{ind.name}</h3>
                  <p className="text-xs text-slate-300 leading-relaxed mb-6">{ind.desc}</p>
                </div>

                <div className="pt-4 border-t border-slate-800/80 space-y-2">
                  {ind.items.map((item, i) => (
                    <div key={i} className="flex items-center space-x-2 text-xs text-slate-400 font-medium">
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

