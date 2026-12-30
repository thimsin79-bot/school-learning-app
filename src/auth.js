// Sign-in, sign-out and role-based redirects, using Neon Auth.
//
// The app role comes from the Neon Auth user's `role` field
// (neon_auth."user".role). Users cannot change it themselves: Neon Auth
// rejects role updates from the browser (FIELD_NOT_ALLOWED). An admin sets
// it on the database side. A new account has role 'user' (no app role yet).
// There is no sign-up here: admins create accounts.
import { authClient, isAuthApiError } from './auth-client.js';
import { LOGIN_DOMAIN } from './config.js';

const PUBLIC_ROOT = new URL('../public/', import.meta.url).href;
const LOGIN_PAGE = PUBLIC_ROOT + 'index.html';
const APP_ROLES = ['admin', 'teacher', 'parent', 'student'];

export function homeForRole(role) {
  return PUBLIC_ROOT + role + '/';
}

// Returns { user, role } for the signed-in user, or null if signed out.
// role is an app role, or null if the account has no app role yet.
export async function currentUser() {
  const { data } = await authClient.getSession();
  const user = data?.user;
  if (!user) return null;
  const role = APP_ROLES.includes(user.role) ? user.role : null;
  return { user, role };
}

// A full email is used as typed. A plain user name gets the school login domain.
export function toLoginEmail(username) {
  const name = username.trim().toLowerCase();
  return name.includes('@') ? name : `${name}@${LOGIN_DOMAIN}`;
}

// Sign in with a user name (or email) and password.
// Throws an Error with a code: 'invalid' (Neon Auth refused) or 'network'.
export async function signIn(username, password) {
  try {
    const { data } = await authClient.signIn.email({ email: toLoginEmail(username), password });
    return data;
  } catch (e) {
    const err = new Error(e?.message || 'sign-in failed');
    err.code = isAuthApiError(e) ? 'invalid' : 'network';
    throw err;
  }
}

// Admin only (Neon Auth refuses anyone else). Creates an account with an app role.
// Throws an Error with a code: 'exists', 'refused' or 'network'.
export async function createAccount({ name, username, password, role }) {
  try {
    const { data, error } = await authClient.admin.createUser({
      email: toLoginEmail(username), password, name, role,
    });
    if (error) throw error;
    return data.user;
  } catch (e) {
    const err = new Error(e?.message || 'create account failed');
    if (/already exists/i.test(`${e?.code} ${e?.message}`)) err.code = 'exists';
    else err.code = isAuthApiError(e) || e?.status ? 'refused' : 'network';
    throw err;
  }
}

// Admin only (Neon Auth refuses anyone else). Sets a new password and signs the
// account out everywhere. An admin who changes their own password stays signed in.
// Throws an Error with a code: 'refused', 'network', or 'sessions_open' when the
// password was changed but the old sign-ins could not be closed.
export async function resetPassword(userId, newPassword, isSelf) {
  const run = async (work, refused) => {
    try {
      const { error } = await work();
      if (error) throw error;
    } catch (e) {
      throw Object.assign(new Error(e?.message || 'reset failed'), { code: refused ?? (isAuthApiError(e) || e?.status ? 'refused' : 'network') });
    }
  };
  await run(() => authClient.admin.setUserPassword({ userId, newPassword }));
  if (!isSelf) await run(() => authClient.admin.revokeUserSessions({ userId }), 'sessions_open');
}

// Admin only (Neon Auth refuses anyone else). The user name and the role stay as they are.
// Throws an Error with a code: 'refused' or 'network'.
async function change(work) {
  try {
    const { error } = await work();
    if (error) throw error;
  } catch (e) {
    throw Object.assign(new Error(e?.message || 'account change failed'), { code: isAuthApiError(e) || e?.status ? 'refused' : 'network' });
  }
}
export const renameAccount = (userId, name) => change(() => authClient.admin.updateUser({ userId, data: { name } }));
// Also signs the account out everywhere. Ask GET /accounts/:id/links first.
export const deleteAccount = (userId) => change(() => authClient.admin.removeUser({ userId }));

export async function endSession() {
  await authClient.signOut();
}

export async function signOut() {
  await endSession();
  window.location.replace(LOGIN_PAGE + '?msg=signed_out');
}

// Login page: if already signed in with an app role, go to that role's home.
export async function redirectIfSignedIn() {
  const current = await currentUser();
  if (current?.role) {
    window.location.replace(homeForRole(current.role));
  }
}

// Role pages: returns { user, role } when the user may view this page.
// Otherwise redirects (signed out, or wrong role) and returns null.
export async function requireRole(expectedRole) {
  const current = await currentUser();
  if (!current) {
    window.location.replace(LOGIN_PAGE);
    return null;
  }
  if (!current.role) {
    window.location.replace(LOGIN_PAGE + '?msg=no_role');
    return null;
  }
  if (current.role !== expectedRole) {
    window.location.replace(homeForRole(current.role));
    return null;
  }
  return current;
}
