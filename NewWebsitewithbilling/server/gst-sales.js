import { allowedSalesTaxes, gstTreatment, isGstin, isSez, isStateCode, requiresGstin } from '../src/services/gst-treatments.js';
import { decimal, id, text } from './erp-input.js';
import { fail } from './platform.js';

export const missingLut = 'No valid LUT is available for the selected company GSTIN and financial year. Please update the Company LUT Master before generating this invoice without payment of IGST.';
const classifications = { exempt: 'exempt', nil: 'nil', non_gst: 'non_gst' };
const deemedCategories = ['Advance Authorisation', 'EPCG Authorisation', 'Export Oriented Unit'];

export function draftGstTerms(body, customer) {
  const treatment = gstTreatment(customer.gst_treatment);
  const supply = body.tax_treatment || '';
  if (supply && !allowedSalesTaxes(treatment).includes(supply))
    throw fail(400, 'The selected tax treatment is unavailable for this customer.');
  if (!treatment && !supply) return {};
  return {
    customer_treatment: treatment,
    supply_type: supply,
    place_of_supply_code: customer.gst_profile?.place_of_supply_code || '',
    destination_country: customer.gst_profile?.country || '',
    currency: customer.gst_profile?.currency || 'INR'
  };
}

export async function resolveSalesTax(client, body, customer, issued, branchId, { issuer, services = false }) {
  const treatment = gstTreatment(customer?.gst_treatment);
  const supply = body.tax_treatment || 'regular';
  if (issuer.revision_id && issuer.branch_gstin && issuer.branch_gstin.slice(2, 12) !== issuer.pan)
    throw fail(409, 'The branch GSTIN does not belong to the approved issuer PAN.');
  const legacy = !body.tax_treatment && !treatment;
  if (legacy) return { interstate: body.is_interstate === true, details: {}, lutId: null };
  if (!allowedSalesTaxes(treatment, services).includes(supply))
    throw fail(400, 'The selected tax treatment is unavailable for this customer or type of supply.');
  const overseas = treatment === 'overseas';
  const sez = isSez(treatment);
  const zeroRated = /^(export|sez)_/.test(supply);
  const underLut = supply.endsWith('_lut');
  const gstin = String(issuer.gstin || '').trim().toUpperCase();
  if (underLut && !isGstin(issuer.branch_gstin)) throw fail(409, missingLut);
  if (!isGstin(gstin)) throw fail(400, 'Configure the supplier GSTIN before finalising a classified invoice.');
  const profile = customer?.gst_profile ?? {};
  const recipientGstin = String(customer?.gstin || body.customer_gstin || '').trim().toUpperCase();
  if (requiresGstin(treatment) && !isGstin(customer?.gstin))
    throw fail(400, 'Record a valid GSTIN on the customer for this GST treatment.');
  const code = overseas ? '96' : text(body.place_of_supply_code || profile.place_of_supply_code, 'place of supply state code', false, 2);
  if (!overseas && !isStateCode(code)) throw fail(400, 'Enter the state code for the applicable place of supply.');
  const country = overseas ? text(body.destination_country || profile.country, 'destination country', true, 2).toUpperCase() : 'IN';
  if (overseas && (!/^[A-Z]{2}$/.test(country) || country === 'IN'))
    throw fail(400, 'Enter the two-letter destination country code for the export.');
  const eligibility = text(body.gst_eligibility_reference, 'eligibility reference', false, 500);
  const category = text(body.deemed_export_category, 'deemed export category', false, 100);
  if ((zeroRated || supply === 'merchant' || supply === 'deemed' || classifications[supply]) && !eligibility)
    throw fail(400, 'Enter the supporting approval, eligibility or classification reference.');
  if (zeroRated && sez && (!profile.sez_approval || !profile.sez_operations))
    throw fail(400, 'Record the customer SEZ Letter of Approval and authorised operations reference.');
  if (supply === 'merchant' && (!isGstin(recipientGstin) || !profile.merchant_registration))
    throw fail(400, 'Record the merchant exporter GSTIN and registration before applying concessional GST.');
  if (supply === 'deemed' && (!isGstin(recipientGstin) || !deemedCategories.includes(category)))
    throw fail(400, 'Select an eligible deemed export category for a GST-registered recipient.');
  const records = [];
  if (zeroRated && sez) records.push(['Authorised operations', profile.sez_operations]);
  if (supply.endsWith('_paid')) records.push(['IGST-paid eligibility', eligibility]);
  if (supply === 'merchant') records.push(['Merchant exporter registration', profile.merchant_registration]);
  for (const [kind, reference] of records) {
    const { rowCount } = await client.query(
      "SELECT 1 FROM gst_documents WHERE customer_id=$1 AND kind=$2 AND reference=$3 AND status='Verified' AND contents IS NOT NULL",
      [customer?.id, kind, reference]
    );
    if (!rowCount) throw fail(409, `Attach and verify the ${kind} PDF on the customer record with this reference.`);
  }

  let lut;
  if (underLut) {
    const financialYear = Number(issued.slice(0, 4)) - (Number(issued.slice(5, 7)) < 4 ? 1 : 0);
    lut = (await client.query(
      `SELECT id,arn,financial_year FROM gst_luts WHERE gstin=$1 AND financial_year=$2
       AND approved_at IS NOT NULL AND filed_on<=$3 AND $3 BETWEEN valid_from AND valid_until FOR SHARE`,
      [gstin, financialYear, issued]
    )).rows[0];
    if (!lut) throw fail(409, missingLut);
  }

  const currency = overseas ? text(body.currency || profile.currency || 'INR', 'currency', true, 3).toUpperCase() : 'INR';
  if (!/^[A-Z]{3}$/.test(currency)) throw fail(400, 'Enter a three-letter invoice currency code.');
  const exchangeRate = currency === 'INR' ? '1' : decimal(body.exchange_rate, 'exchange rate to INR', 12, 6, true);
  const interstate = overseas || sez || code !== gstin.slice(0, 2);
  const supplyTypes = { export_paid: 'EXPWP', export_lut: 'EXPWOP', sez_paid: 'SEZWP', sez_lut: 'SEZWOP', deemed: 'DEXP' };
  const registered = isGstin(recipientGstin);
  const gstr1 = overseas ? '6A' : zeroRated && sez ? '6B' : supply === 'deemed' ? '6C' :
    classifications[supply] ? '8' : registered ? 'B2B' : 'B2C';
  const endorsement = zeroRated
    ? 'SUPPLY MEANT FOR ' + (sez ? 'SUPPLY TO SEZ UNIT OR SEZ DEVELOPER FOR AUTHORISED OPERATIONS' : 'EXPORT') +
      (underLut ? ' UNDER BOND OR LETTER OF UNDERTAKING WITHOUT PAYMENT OF INTEGRATED TAX' : ' ON PAYMENT OF INTEGRATED TAX')
    : '';
  const merchantDue = supply === 'merchant'
    ? (await client.query('SELECT ($1::date+90)::text AS due', [issued])).rows[0].due
    : '';
  return {
    interstate,
    rateOverride: underLut || classifications[supply] ? '0' : supply === 'merchant' ? '0.1' : null,
    requiresZeroRate: Boolean(classifications[supply]),
    requiresPositiveRate: supply.endsWith('_paid') || supply === 'deemed',
    // Existing job-work orders and rate schedules are booked in INR.
    conversion: services ? '1' : exchangeRate,
    lutId: lut?.id ?? null,
    details: {
      branch_id: branchId, supplier_gstin: gstin, supplier_address: issuer.supplier_address || '',
      customer_treatment: treatment, supply_type: supply,
      place_of_supply_code: code, country, currency, rate_currency: services ? 'INR' : currency, exchange_rate: exchangeRate, eligibility_reference: eligibility,
      deemed_export_category: category, lut_arn: lut?.arn ?? '', lut_financial_year: lut?.financial_year ?? null,
      merchant_export_due_on: merchantDue,
      endorsement, gstr1, gstr3b: zeroRated ? '3.1(b)' : supply === 'non_gst' ? '3.1(e)' : classifications[supply] ? '3.1(c)' : '3.1(a)',
      einvoice_supply_type: supplyTypes[supply] || (registered && !classifications[supply] ? 'B2B' : ''),
      iec: text(body.iec || profile.iec, 'IEC', false, 20),
      incoterms: text(body.incoterms || profile.incoterms, 'Incoterms', false, 30),
      shipping_details: text(body.shipping_details, 'shipping details', false, 1000),
      refund_tracking: supply === 'deemed' || zeroRated ? 'Review required' : ''
    }
  };
}

export function optionalInvoiceBranch(value) {
  return value ? id(value) : null;
}
