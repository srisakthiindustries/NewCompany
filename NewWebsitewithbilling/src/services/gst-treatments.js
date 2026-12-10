export const gstTreatments = {
  regular: 'Registered Business – Regular',
  unregistered: 'Unregistered Business',
  composition: 'Registered Business – Composition',
  consumer: 'Consumer',
  overseas: 'Overseas / Export Customer',
  sez_unit: 'Special Economic Zone (SEZ) Unit',
  sez_developer: 'Special Economic Zone (SEZ) Developer',
  deemed_export: 'Deemed Export',
  merchant_exporter: 'Merchant Exporter'
};

export const isSez = (treatment) => treatment === 'sez_unit' || treatment === 'sez_developer';
export const requiresGstin = (treatment) => ['regular', 'composition', 'sez_unit', 'sez_developer', 'deemed_export', 'merchant_exporter'].includes(treatment);
export const isStateCode = (value) => /^(0[1-9]|[12][0-9]|3[0-8]|97)$/.test(value || '');
export const isGstin = (value) => /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[A-Z0-9]$/.test(value || '') && isStateCode(value.slice(0, 2));

export function gstTreatment(value) {
  const name = String(value || '').trim();
  if (Object.hasOwn(gstTreatments, name)) return name;
  const label = Object.entries(gstTreatments).find(([, label]) => label.toLowerCase() === name.toLowerCase());
  if (label) return label[0];
  const provider = {
    regular: 'regular',
    composition: 'composition',
    'sez unit': 'sez_unit',
    'sez developer': 'sez_developer'
  };
  const lower = name.toLowerCase();
  return Object.hasOwn(provider, lower) ? provider[lower] : '';
}

export const salesTaxOptions = {
  regular: 'Regular GST',
  export_paid: 'Export with payment of IGST',
  export_lut: 'Export without payment of IGST under LUT',
  sez_paid: 'SEZ with payment of IGST',
  sez_lut: 'SEZ without payment of IGST under LUT',
  merchant: 'Merchant exporter – concessional GST',
  deemed: 'Deemed export',
  exempt: 'Exempt supply',
  nil: 'Nil-rated supply',
  non_gst: 'Non-GST supply'
};

export function allowedSalesTaxes(treatment, services = false) {
  if (treatment === 'overseas') return ['export_lut', 'export_paid'];
  if (isSez(treatment)) return ['regular', 'sez_lut', 'sez_paid'];
  const modes = ['regular', 'exempt', 'nil', 'non_gst'];
  if (!services && treatment === 'merchant_exporter') modes.push('merchant');
  if (!services && treatment === 'deemed_export') modes.push('deemed');
  return modes;
}
