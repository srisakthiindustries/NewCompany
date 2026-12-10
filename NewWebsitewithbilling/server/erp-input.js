import { fail } from './platform.js';

export function id(value) {
  if (
    !/^\d+$/.test(String(value)) ||
    Number(value) < 1 ||
    Number(value) > 2147483647
  )
    throw fail(400, 'Choose a valid record');
  return Number(value);
}

export function text(value, label, required = true, limit = 300) {
  if (value == null && !required) return '';
  if (
    typeof value !== 'string' ||
    (required && !value.trim()) ||
    value.trim().length > limit
  )
    throw fail(400, 'Enter a valid ' + label);
  return value.trim();
}

export function date(value, label) {
  const parsed = new Date(value + 'T00:00:00Z');
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(parsed.valueOf()) ||
    parsed.toISOString().slice(0, 10) !== value ||
    value.startsWith('0000')
  )
    throw fail(400, 'Enter a valid ' + label);
  return value;
}

export function decimal(
  value,
  label,
  wholeDigits = 10,
  fractionDigits = 4,
  positive = false
) {
  const number = String(value);
  if (
    !new RegExp(`^\\d{1,${wholeDigits}}(?:\\.\\d{1,${fractionDigits}})?$`).test(
      number
    ) ||
    (positive && Number(number) <= 0)
  ) {
    throw fail(400, 'Enter a valid ' + label);
  }
  return number;
}

export function submissionId(value) {
  if (
    typeof value !== 'string' ||
    !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  )
    throw fail(400, 'A valid submission ID is required');
  return value;
}
