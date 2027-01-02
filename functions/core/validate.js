// Small checks for request bodies. Each returns a clean value or throws 400.
import { ApiError } from './errors.js';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const isUuid = (value) => typeof value === 'string' && UUID.test(value);

export function text(value, max = 100) {
  const clean = typeof value === 'string' ? value.trim() : '';
  if (!clean) throw new ApiError(400, 'missing');
  if (clean.length > max) throw new ApiError(400, 'too_long');
  return clean;
}

export const optionalText = (value, max = 100) => (value == null || value === '' ? null : text(value, max));

export function uuid(value) {
  if (!value) throw new ApiError(400, 'missing');
  if (!isUuid(value)) throw new ApiError(400, 'invalid');
  return value;
}

export const optionalUuid = (value) => (value == null || value === '' ? null : uuid(value));

// A real calendar date written YYYY-MM-DD, from 1900 to 2100 (0024 is a typing mistake).
export function isDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  if (value < '1900-01-01' || value > '2100-12-31') return false;
  const day = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}

export function date(value) {
  if (!value) throw new ApiError(400, 'missing');
  if (!isDate(value)) throw new ApiError(400, 'bad_date');
  return value;
}

// The server's clock is not in Cambodia, where the day starts 7 hours before UTC.
export const schoolToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Phnom_Penh' });

// A date of birth may be left out, but it is never in the future.
export function birthDate(value) {
  if (value == null || value === '') return null;
  if (date(value) > schoolToday()) throw new ApiError(400, 'bad_date');
  return value;
}

export function sex(value) {
  if (value == null || value === '') return null;
  if (value !== 'M' && value !== 'F') throw new ApiError(400, 'invalid');
  return value;
}

// A small picture inside a data address, about 110 KB. The browser makes it small first.
export function optionalPicture(value, code) {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || value.length > 150_000 || !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(value)) {
    throw new ApiError(400, code);
  }
  return value;
}

export function studentCode(value) {
  const code = text(value, 30);
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(code)) throw new ApiError(400, 'bad_code');
  return code;
}

// A whole number from 1 to max.
export function whole(value, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) throw new ApiError(400, 'bad_number');
  return value;
}
