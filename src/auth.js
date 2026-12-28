// Sign-in, sign-up, sign-out and role-based redirects, using Neon Auth.
//
// The app role comes from the Neon Auth user's `role` field
// (neon_auth."user".role). Users cannot change it themselves: Neon Auth
// rejects role updates from the browser (FIELD_NOT_ALLOWED). An admin sets
// it on the database side. A new account has role 'user' (no app role yet).
import { authClient, isAuthApiError } from './auth-client.js';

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

// The Neon Auth client throws AuthApiError for rejected requests (wrong password,
// account already exists). Any other failure is treated as a network problem.
// Throws an Error with a code: 'invalid', 'exists', 'rejected' or 'network'.
function toAuthError(e, context) {
  const err = new Error(e?.message || 'request failed');
  if (isAuthApiError(e)) {
    const text = (String(e.code || '') + ' ' + (e.message || '')).toUpperCase();
    if (context === 'signin') err.code = 'invalid';
    else if (text.includes('ALREADY')) err.code = 'exists';
    else err.code = 'rejected';
  } else {
    err.code = 'network';
  }
  return err;
}

// Sign in. Throws an Error with a code (see toAuthError).
export async function signIn(email, password) {
  try {
    const { data } = await authClient.signIn.email({ email, password });
    return data;
  } catch (e) {
    throw toAuthError(e, 'signin');
  }
}

// Create an account. New accounts have no app role until an admin sets one.
export async function signUp(name, email, password) {
  try {
    const { data } = await authClient.signUp.email({ name, email, password });
    return data;
  } catch (e) {
    throw toAuthError(e);
  }
}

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
