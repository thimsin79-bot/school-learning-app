// Who may use a route. Row Level Security already stops everyone else;
// these checks give a clear 403 instead of an empty answer.
import { many, one } from './db.js';
import { ApiError } from './errors.js';

export async function needRole(db, role) {
  const { ok } = await one(db, 'select coalesce(public.current_app_role() = $1, false) as ok', [role]);
  if (!ok) throw new ApiError(403, 'forbidden');
}

export async function needAdmin(db) {
  const { ok } = await one(db, 'select public.is_admin() as ok');
  if (!ok) throw new ApiError(403, 'forbidden');
}

// Wraps a handler, so that only an admin reaches it.
export const admin = (handler) => async (db, request) => {
  await needAdmin(db);
  return handler(db, request);
};

// The account that is being linked must have this role. No account is fine.
export async function needAccountRole(db, userId, role) {
  if (!userId) return;
  const rows = await many(db, 'select 1 from public.app_users() where id = $1 and role = $2', [userId, role]);
  if (!rows.length) throw new ApiError(400, 'wrong_role');
}
