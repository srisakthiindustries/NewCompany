import React, { useState } from 'react';
import { allowedSalesTaxes, gstTreatment, salesTaxOptions } from '../services/gst-treatments';

export default function GstInvoiceFields({ customer, branches, services = false, onChange, allowNonTaxable = true }) {
  const treatment = gstTreatment(customer?.gst_treatment);
  const profile = customer?.gst_profile ?? {};
  const verified = customer?.gst_verified_documents ?? [];
  const paidReferences = verified.filter((row) => row.kind === 'IGST-paid eligibility' && row.reference);
  const authorisedSez = Boolean(profile.sez_approval && profile.sez_operations &&
    verified.some((row) => row.kind === 'Authorised operations' && row.reference === profile.sez_operations));
  const options = allowedSalesTaxes(treatment, services).filter((option) => {
    if (!allowNonTaxable && ['exempt', 'nil', 'non_gst'].includes(option)) return false;
    if (option.endsWith('_paid') && !paidReferences.length) return false;
    if (option.startsWith('sez_') && !authorisedSez) return false;
    if (option === 'merchant') return Boolean(profile.merchant_registration &&
      verified.some((row) => row.kind === 'Merchant exporter registration' && row.reference === profile.merchant_registration));
    return true;
  });
  const [choice, setChoice] = useState('');
  const mode = options.includes(choice) ? choice : treatment ? options[0] : '';
  const overseas = treatment === 'overseas';
  return (
    <fieldset className="platform-panel grid gap-3 sm:grid-cols-2" onChange={onChange}>
      <legend>Invoice GST treatment</legend>
      <label>Transaction tax treatment <select name="tax_treatment" value={mode} onChange={(event) => setChoice(event.target.value)}>
        {!treatment && <option value="">Existing domestic settings</option>}
        {options.map((option) => <option key={option} value={option}>{salesTaxOptions[option]}</option>)}
      </select></label>
      {mode && (
        <>
          {branches && <label>Supplier branch <select name="branch_id" required={mode.endsWith('_lut')}>
            <option value="">Company registration</option>
            {branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}{branch.gstin ? ` · ${branch.gstin}` : ''}</option>)}
          </select></label>}
          {overseas ? (
            <>
              <label>Destination country code <input name="destination_country" maxLength={2} required defaultValue={profile.country || ''} /></label>
              <label>Currency <input name="currency" maxLength={3} required defaultValue={profile.currency || 'INR'} /></label>
              <label>Exchange rate to INR <input name="exchange_rate" type="number" step="0.000001" min="0.000001" defaultValue={profile.currency && profile.currency !== 'INR' ? '' : '1'} /></label>
              <label>IEC <input name="iec" defaultValue={profile.iec || ''} /></label>
              <label>Incoterms <input name="incoterms" defaultValue={profile.incoterms || ''} /></label>
            </>
          ) : <label>Place-of-supply GST state code <input name="place_of_supply_code" maxLength={2} required defaultValue={profile.place_of_supply_code || ''} /></label>}
          {mode === 'deemed' && <label>Deemed export category <select name="deemed_export_category" required defaultValue="">
            <option value="">Select authorisation</option>
            {['Advance Authorisation', 'EPCG Authorisation', 'Export Oriented Unit'].map((value) => <option key={value}>{value}</option>)}
          </select></label>}
          {mode.endsWith('_paid') ? <label>Verified IGST-paid eligibility <select name="gst_eligibility_reference" required defaultValue="">
            <option value="">Select approval reference</option>
            {[...new Set(paidReferences.map((row) => row.reference))].map((reference) => <option key={reference}>{reference}</option>)}
          </select></label> : mode !== 'regular' && <label>Eligibility or approval reference <input name="gst_eligibility_reference" maxLength={500} required /></label>}
          {mode.endsWith('_lut') && <p>The ERP checks the approved supplier LUT against the invoice date.</p>}
          {mode.endsWith('_paid') && <p>Use this route only where the applicable notification permits payment of IGST.</p>}
          {(mode.startsWith('export_') || mode.startsWith('sez_')) && <label>Shipping details <input name="shipping_details" maxLength={1000} /></label>}
        </>
      )}
    </fieldset>
  );
}

export function GstInvoiceMetadata({ invoice }) {
  const gst = invoice.gst_details;
  if (!gst?.supply_type) return null;
  const labels = [
    ['supplier_gstin', 'Supplier GSTIN'], ['place_of_supply_code', 'Place of supply code'],
    ['country', 'Country'], ['currency', 'Currency'], ['exchange_rate', 'Exchange rate to INR'],
    ['lut_arn', 'LUT ARN'], ['lut_financial_year', 'LUT financial year'], ['iec', 'IEC'],
    ['incoterms', 'Incoterms'], ['shipping_details', 'Shipping details'],
    ['merchant_export_due_on', 'Merchant export due date']
  ];
  return (
    <div className="my-3 space-y-2 text-sm">
      <p className="font-semibold">{salesTaxOptions[gst.supply_type]}</p>
      {gst.endorsement && <p className="font-bold">{gst.endorsement}</p>}
      <dl className="grid grid-cols-2 gap-1">
        {labels.filter(([name]) => gst[name]).map(([name, label]) => (
          <div key={name}><dt className="inline font-semibold">{label} </dt><dd className="inline">{gst[name]}</dd></div>
        ))}
      </dl>
    </div>
  );
}
