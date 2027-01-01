// Two small query helpers. They use only `rows`, so tests can run them on PGlite.
import { ApiError } from './errors.js';

export const many = async (db, sql, params) => (await db.query(sql, params)).rows;

export async function one(db, sql, params) {
  const row = (await db.query(sql, params)).rows[0];
  if (!row) throw new ApiError(404, 'not_found');
  return row;
}
