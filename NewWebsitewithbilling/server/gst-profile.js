import { gstTreatment, isGstin, isStateCode, requiresGstin } from '../src/services/gst-treatments.js';
import { fail } from './platform.js';

const profileLengths = {
  country: 2,
  currency: 3,
  place_of_supply_code: 2,
  iec: 20,
  incoterms: 30,
  sez_registration: 100,
  sez_approval: 100,
  sez_operations: 200,
  lut_reference: 100,
  merchant_registration: 100
};

export function readGstProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile))
    throw fail(400, 'Enter a GST profile.');
  const values = {};
  for (const [key, limit] of Object.entries(profileLengths)) {
    if (!Object.hasOwn(profile, key)) continue;
    if (typeof profile[key] !== 'string' || profile[key].trim().length > limit)
      throw fail(400, 'Invalid ' + key.replaceAll('_', ' '));
    values[key] = profile[key].trim();
  }
  if (values.country) {
    values.country = values.country.toUpperCase();
    if (!/^[A-Z]{2}$/.test(values.country)) throw fail(400, 'Enter a two-letter country code.');
  }
  if (values.currency) {
    values.currency = values.currency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(values.currency)) throw fail(400, 'Enter a three-letter currency code.');
  }
  if (values.place_of_supply_code && !isStateCode(values.place_of_supply_code))
    throw fail(400, 'Enter a recognised place-of-supply state code.');
  return values;
}

export function validateGstParty(fields, existing) {
  const profileChanged = Object.entries(fields.gst_profile ?? {}).some(
    ([key, value]) => value !== (existing?.gst_profile?.[key] ?? '')
  );
  if (Object.hasOwn(fields, 'gst_profile'))
    fields.gst_profile = { ...existing?.gst_profile, ...fields.gst_profile };
  if (!['gstin', 'gst_treatment', 'state_code', 'gst_profile'].some(
    (key) => Object.hasOwn(fields, key) && (key === 'gst_profile' ? profileChanged : (fields[key] || '') !== (existing?.[key] || ''))
  )) return;
  const gstin = (fields.gstin ?? existing?.gstin ?? '').trim().toUpperCase();
  const stateCode = fields.state_code ?? existing?.state_code ?? '';
  const selection = fields.gst_treatment ?? existing?.gst_treatment ?? '';
  const treatment = gstTreatment(selection);
  if (!treatment && selection && selection !== existing?.gst_treatment)
    throw fail(400, 'Choose a GST treatment from the list.');
  if (requiresGstin(treatment) && !gstin)
    throw fail(400, 'GSTIN is required for the selected GST treatment.');
  if (gstin && (treatment || profileChanged) && !isGstin(gstin))
    throw fail(400, 'Enter a valid 15-character Indian GSTIN.');
  if (stateCode && (treatment || profileChanged) && !isStateCode(stateCode))
    throw fail(400, 'Enter a recognised GST state code.');
  if (isGstin(gstin) && stateCode && gstin.slice(0, 2) !== stateCode)
    throw fail(400, 'The state code must match the first two digits of the GSTIN.');
  if (Object.hasOwn(fields, 'gstin')) fields.gstin = gstin;
  if (isGstin(gstin) && !stateCode) fields.state_code = gstin.slice(0, 2);
  if (treatment && Object.hasOwn(fields, 'gst_treatment')) fields.gst_treatment = treatment;
  if (treatment === 'overseas' && fields.gst_profile?.country === 'IN')
    throw fail(400, 'Select an overseas country code for this GST treatment.');
}
